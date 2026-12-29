#!/usr/bin/env node
// Left-bar ways through the whole app:
// (1) last book read at your place, (2) last chapter written even on a new day,
// (3) a note made yesterday from anywhere and from inside a folder in Notes,
// (4) Back returning to the exact view before, with zero new chrome words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-left-ways-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 3, notes: 4, manuscripts: 1, memories: 2, seed: 37, force: true });

// Add a synthetic 2-chapter manuscript with distinct titles and two dated notes inside a folder.
const msId = 'ms-harbour-ledger';
const msRoot = path.join(archive, 'manuscripts', msId);
fs.mkdirSync(msRoot, { recursive: true });
fs.writeFileSync(path.join(msRoot, 'manuscript.json'), JSON.stringify({
  id: msId,
  title: 'Harbour Ledger',
  kind: 'book',
  status: 'draft',
  chapters: [
    { n: 1, title: 'The Quayside', file: '01-the-quayside.md' },
    { n: 2, title: 'Breakwater Crossing', file: '02-breakwater-crossing.md' },
  ],
}, null, 2));
fs.writeFileSync(path.join(msRoot, '01-the-quayside.md'), '# The Quayside\n\nMorning fog hung over the timber slips.\n');
fs.writeFileSync(path.join(msRoot, '02-breakwater-crossing.md'), '# Breakwater Crossing\n\nThe tide turned past the second marker at dusk.\n');

const notesFolder = path.join(archive, 'memory', 'notes', 'Fieldwork');
fs.mkdirSync(notesFolder, { recursive: true });
const yesterdayPath = path.join(notesFolder, 'Tide Tables.md');
const todayPath = path.join(notesFolder, 'Pier Measurements.md');
fs.writeFileSync(yesterdayPath, '# Tide Tables\n\nSpring tide reached four metres at the south sluice.\n');
fs.writeFileSync(todayPath, '# Pier Measurements\n\nTwelve paces from the iron bollard to the lantern.\n');
const nowSec = Date.now() / 1000;
fs.utimesSync(yesterdayPath, nowSec - 86400, nowSec - 86400);
fs.utimesSync(todayPath, nowSec + 5, nowSec + 5);

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  const corpus = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json();
  const work = corpus.works[0];
  const textsRes = await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json();
  const ch2 = textsRes.texts[1] || textsRes.texts[0];
  assert.ok(ch2, 'expected at least one book chapter');

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  // Open Library with Left navigation and seed saved places:
  // - Reader stopped at book chapter 2
  // - Studio stopped at chapter 2 ("Breakwater Crossing") yesterday (not written today!)
  // - Notes last opened "Fieldwork/Pier Measurements.md"
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  await page.evaluate(({ workId, textId, msId }) => {
    window.AX.store.set('last.reader', textId);
    window.AX.store.set('last.' + workId, textId);
    window.AX.store.set('last.studio', `${msId}/02`);
    window.AX.store.set('place.' + msId, { n: 2, kind: 'chapter', at: 18 });
    window.AX.store.set('writtenDay.' + msId, 'yesterday');
    window.AX.store.set('last.notes', 'Fieldwork/Pier Measurements.md');
  }, { workId: work.id, textId: ch2.id, msId });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  await page.waitForSelector('#places .rail-resume[data-resume="human-memory"]:not([hidden])', { timeout: 10000 });

  await runner.check('left bar #places keeps even vertical spacing, untouched .place labels, and quiet flush-right names only', async () => {
    const info = await page.evaluate(() => {
      const places = [...document.querySelectorAll('#places .place')];
      const rects = places.map(el => el.getBoundingClientRect());
      const steps = rects.slice(1).map((r, i) => Math.round((r.top - rects[i].top) * 10) / 10);
      const resumes = Object.fromEntries(
        [...document.querySelectorAll('#places .rail-resume')].map(a => [a.dataset.resume, { hidden: a.hidden, text: a.textContent.trim(), href: a.getAttribute('href') }]),
      );
      return {
        placeNames: places.map(el => el.textContent.trim()),
        steps,
        resumes,
      };
    });
    assert.deepEqual(info.placeNames, ['Library', 'Reader', 'Studio', 'Notes', 'Graph']);
    const maxDiff = Math.max(...info.steps) - Math.min(...info.steps);
    assert.ok(maxDiff <= 1, `uneven place spacing: ${JSON.stringify(info.steps)}`);
    assert.equal(info.resumes.reader.hidden, false);
    assert.equal(info.resumes.reader.text, work.short || work.title);
    assert.equal(info.resumes.studio.hidden, false);
    assert.equal(info.resumes.studio.text, 'Breakwater Crossing');
    assert.equal(info.resumes.studio.href, `#studio/${msId}/02`);
    assert.equal(info.resumes['human-memory'].hidden, false);
    assert.equal(info.resumes['human-memory'].text, 'Pier Measurements');
  });

  await runner.check('(1) 1 press on Reader resume opens last book at saved chapter, and Back returns to Library', async () => {
    await page.locator('#places .rail-resume[data-resume="reader"]').click();
    await page.waitForSelector('.page.reading, .reading-host', { timeout: 15000 });
    await page.waitForFunction(id => location.hash.includes(id), ch2.id, { timeout: 10000 });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    assert.equal(await page.evaluate(() => location.hash), '#library');
  });

  await runner.check('(2) 1 press on Studio resume opens last chapter written even on a new day; Studio itself still opens dashboard', async () => {
    // Clicking the flush-right chapter name jumps straight to chapter 2 even though writtenDay is 'yesterday'
    await page.locator('#places .rail-resume[data-resume="studio"]').click();
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.waitForFunction(id => location.hash.startsWith(`#studio/${id}/02`), msId, { timeout: 10000 });
    // Back returns to Library in 1 step
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    assert.equal(await page.evaluate(() => location.hash), '#library');

    // Clicking Studio itself still opens the Studio dashboard when not written today
    await page.locator('#places .place[href="#studio"]').click();
    await page.waitForSelector('.page.studio-table, .tb-open-sheet', { timeout: 15000 });
    // And from the Studio dashboard, 1 press on the Studio resume still jumps straight to chapter 2
    assert.equal(await page.locator('#places .rail-resume[data-resume="studio"]').isVisible(), true);
    await page.locator('#places .rail-resume[data-resume="studio"]').click();
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.waitForFunction(id => location.hash.startsWith(`#studio/${id}/02`), msId, { timeout: 10000 });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.studio-table, .tb-open-sheet', { timeout: 15000 });
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('(2) Library shelf manuscript press and Morning Pick up resume last chapter written (not Chapter 1)', async () => {
    const msBook = page.locator(`#book-${msId}`);
    await msBook.waitFor({ state: 'visible', timeout: 10000 });
    await msBook.click();
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.waitForFunction(id => location.hash.startsWith(`#studio/${id}/02`), msId, { timeout: 10000 });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

    // Morning page Pick up links to last chapter and includes the newest note
    await page.locator('#head .wordmark').click();
    await page.waitForSelector('.page.morning', { timeout: 15000 });
    const pickLinks = await page.evaluate(() =>
      [...document.querySelectorAll('#rail-here .rh-item')].map(a => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
    );
    const msPick = pickLinks.find(x => x.text === 'Harbour Ledger');
    assert.ok(msPick, `Morning rail missing manuscript: ${JSON.stringify(pickLinks)}`);
    assert.equal(msPick.href, `#studio/${msId}/02`, 'Morning Pick up must resume chapter 2');
    const notePick = pickLinks.find(x => x.text === 'Pier Measurements');
    assert.ok(notePick, `Morning rail missing newest note: ${JSON.stringify(pickLinks)}`);
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('(3) yesterday’s note is 1 press from inside a folder note via both #places resume and Notes .nc-recent, and Back returns cleanly', async () => {
    // Open today's note inside Fieldwork/ via the Notes resume link in 1 press
    await page.locator('#places .rail-resume[data-resume="human-memory"]').click();
    await page.waitForSelector('.sheet', { timeout: 15000 });
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Fieldwork/Pier Measurements.md'), { timeout: 10000 });

    // While reading today's note inside folder Fieldwork/, BOTH #places Notes resume AND .nc-recent show yesterday's note ("Tide Tables")
    await page.waitForFunction(() => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.textContent?.trim() === 'Tide Tables', { timeout: 10000 });
    await page.waitForSelector('#rail-here .nc-recent a', { timeout: 10000 });
    const recentTexts = await page.evaluate(() => [...document.querySelectorAll('#rail-here .nc-recent a')].map(a => a.textContent.trim()));
    assert.ok(recentTexts.includes('Tide Tables'), `expected Tide Tables in .nc-recent inside a folder, got ${JSON.stringify(recentTexts)}`);
    assert.ok(!recentTexts.includes('Pier Measurements'), 'open note should not duplicate itself in .nc-recent');

    // 1 press on Tide Tables in .nc-recent opens yesterday's note; Back returns to Pier Measurements; Back returns to Library
    await page.locator('#rail-here .nc-recent a', { hasText: 'Tide Tables' }).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Fieldwork/Tide Tables.md'), { timeout: 10000 });
    await page.locator('#back').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Fieldwork/Pier Measurements.md'), { timeout: 10000 });
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    assert.equal(await page.evaluate(() => location.hash), '#library');
  });

  await runner.check('top-bar mode hides .rail-resume and .rail-fill completely', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=top&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    const vis = await page.evaluate(() =>
      [...document.querySelectorAll('#places .rail-resume, #places .rail-fill')].filter(el => getComputedStyle(el).display !== 'none').length,
    );
    assert.equal(vis, 0, 'resume/fill elements must stay hidden in top-bar mode');
  });

  await ctx.close();
  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true });
}

runner.finish();
