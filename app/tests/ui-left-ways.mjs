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
fs.writeFileSync(todayPath, '# Pier Measurements\n\nTwelve paces from the iron bollard to the lantern. See [[Tide Tables]].\n');
const nowSec = Date.now() / 1000;
fs.utimesSync(yesterdayPath, nowSec - 86400, nowSec - 86400);
fs.utimesSync(todayPath, nowSec + 5, nowSec + 5);

const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  const corpus = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json();
  const work = corpus.works[0];
  const work2 = corpus.works[1] || corpus.works[0];
  const textsRes = await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work.id)}/texts`, { headers: srv.headers })).json();
  const ch2 = textsRes.texts[1] || textsRes.texts[0];
  const texts2Res = await (await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work2.id)}/texts`, { headers: srv.headers })).json();
  const work2Ch1 = texts2Res.texts[0];
  assert.ok(ch2 && work2Ch1, 'expected book chapters');

  const putState = async (key, value) => {
    const res = await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, value, seq: Date.now() * 1000 + Math.floor(Math.random() * 900) }),
    });
    assert.equal(res.ok, true, `PUT /api/state ${key} failed: ${res.status}`);
  };

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  await runner.check('fresh window with no saved note shows no name beside Notes, and pressing Notes opens newest notes', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nopharos=1&fresh#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.waitForTimeout(300);
    const noteResumeHidden = await page.evaluate(() => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.hidden);
    assert.equal(noteResumeHidden, true, 'Notes resume must stay hidden when no note has been opened yet');
    await page.locator('#places .place[href="#human-memory"]').click();
    await page.waitForSelector('.fp-newest .fp-row', { timeout: 15000 });
    await page.locator('#places .place[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  // Seed saved places in server state:
  // - Reader stopped at book 1 chapter 2
  // - Studio stopped at chapter 2 ("Breakwater Crossing") yesterday (not written today!)
  // - Notes stopped at older note "Fieldwork/Tide Tables.md" (while "Pier Measurements.md" has a newer mtime!)
  await putState('last.reader', ch2.id);
  await putState('last.' + work.id, ch2.id);
  await putState('last.studio', `${msId}/02`);
  await putState('place.' + msId, { n: 2, kind: 'chapter', at: 18 });
  await putState('writtenDay.' + msId, 'yesterday');
  await putState('last.notes', 'Fieldwork/Tide Tables.md');

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  await page.waitForSelector('#places .rail-resume[data-resume="human-memory"]:not([hidden])', { timeout: 10000 });

  await runner.check('left bar #places keeps even vertical spacing, untouched .place labels, and names the exact note Notes opens (even when another file is newer)', async () => {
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
    assert.equal(info.resumes['human-memory'].text, 'Tide Tables');

    // Pressing Notes itself opens that exact same note (Tide Tables, not the newer-mtime Pier Measurements)
    await page.locator('#places .place[href="#human-memory"]').click();
    await page.waitForSelector('.sheet', { timeout: 15000 });
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Fieldwork/Tide Tables.md', { timeout: 10000 });
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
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
    const notePick = pickLinks.find(x => x.text === 'Tide Tables');
    assert.ok(notePick, `Morning rail missing last note: ${JSON.stringify(pickLinks)}`);
    await page.locator('#back').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('(3) inside a folder note, .nc-recent offers yesterday’s/recent note in 1 press, and renaming a linked note keeps the renamed note beside Notes', async () => {
    // Open Tide Tables via Notes resume in 1 press; while reading it, Notes resume hides (same as Reader/Studio) and .nc-recent offers Pier Measurements
    await page.locator('#places .rail-resume[data-resume="human-memory"]').click();
    await page.waitForSelector('.sheet', { timeout: 15000 });
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Fieldwork/Tide Tables.md'), { timeout: 10000 });
    await page.waitForFunction(() => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.hidden === true, null, { timeout: 10000 });
    await page.locator('#rail-here .nc-crumb[data-dest=""]').click();
    await page.waitForSelector('#rail-here .nc-recent a', { timeout: 10000 });
    const recentTexts = await page.evaluate(() => [...document.querySelectorAll('#rail-here .nc-recent a')].map(a => a.textContent.trim()));
    assert.ok(recentTexts.includes('Pier Measurements'), `expected Pier Measurements in .nc-recent inside a folder, got ${JSON.stringify(recentTexts)}`);
    assert.ok(!recentTexts.includes('Tide Tables'), 'open note should not duplicate itself in .nc-recent');

    // Rename Tide Tables -> Tide Charts (which rewrites the link inside Pier Measurements.md, giving Pier Measurements a newer mtime)
    const titleInput = page.locator('.ns-title');
    await titleInput.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Tide Charts');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Fieldwork/Tide Charts.md', { timeout: 10000 });

    // Leave to Library: the bar beside Notes must name Tide Charts (NOT Pier Measurements whose backlink was rewritten), and pressing Notes opens Tide Charts
    await page.locator('#places .place[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.textContent?.trim() === 'Tide Charts', { timeout: 10000 });
    await page.locator('#places .place[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Fieldwork/Tide Charts.md', { timeout: 10000 });
    await page.locator('#places .place[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('deleting the named note externally clears the name beside Notes, and external state changes update Notes, Reader, and Studio together', async () => {
    // Delete the named note on disk (as another computer or file sync would)
    const renamedPath = path.join(notesFolder, 'Tide Charts.md');
    fs.unlinkSync(renamedPath);
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await page.waitForFunction(() => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.hidden === true, null, { timeout: 10000 });
    // Pressing Notes now opens newest notes instead of a dead link
    await page.locator('#places .place[href="#human-memory"]').click();
    await page.waitForSelector('.fp-newest .fp-row', { timeout: 15000 });
    await page.locator('#places .place[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

    // Simulate another window / synced computer changing Notes, Reader, and Studio in state.json
    await putState('last.notes', 'Fieldwork/Pier Measurements.md');
    await putState('last.reader', work2Ch1.id);
    await putState('last.' + work2.id, work2Ch1.id);
    await putState('last.studio', `${msId}/01`);
    await putState('place.' + msId, { n: 1, kind: 'chapter', at: 0 });

    await page.waitForFunction((expectedBook) => {
      const n = document.querySelector('#places .rail-resume[data-resume="human-memory"]');
      const r = document.querySelector('#places .rail-resume[data-resume="reader"]');
      const s = document.querySelector('#places .rail-resume[data-resume="studio"]');
      return !n?.hidden && n?.textContent?.trim() === 'Pier Measurements'
        && !r?.hidden && r?.textContent?.trim() === expectedBook
        && !s?.hidden && s?.textContent?.trim() === 'The Quayside';
    }, work2.short || work2.title, { timeout: 10000 });

    // Pressing Notes opens Pier Measurements (matching the bar)
    await page.locator('#places .place[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Fieldwork/Pier Measurements.md', { timeout: 10000 });
    await page.locator('#places .place[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

    // Pressing Reader opens Book 2 (matching the bar)
    await page.locator('#places .place[href="#reader"]').click();
    await page.waitForFunction(id => location.hash.includes(id), work2Ch1.id, { timeout: 10000 });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });

    // Pressing Studio resume opens Chapter 1 ("The Quayside", matching the bar)
    await page.locator('#places .rail-resume[data-resume="studio"]').click();
    await page.waitForFunction(id => location.hash.startsWith(`#studio/${id}/01`), msId, { timeout: 10000 });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  });

  await runner.check('Morning comes to rest when the last note is gone, or cannot be asked for', async () => {
    const quick = (what, ms = 10000) => Promise.race([what, new Promise((_, no) => { setTimeout(() => no(new Error('the page does not answer')), ms).unref(); })]);
    const asked = []; let refuse = false;
    const p2 = await ctx.newPage();
    p2.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await p2.route('**/api/notes/list*', route => { asked.push(route.request().url()); return refuse ? route.abort() : route.continue(); });
    try {
      for (refuse of [false, true]) {
        await putState('last.notes', refuse ? 'Fieldwork/Pier Measurements.md' : 'Fieldwork/Carried Off.md');
        asked.length = 0;
        await quick(p2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nopharos=1&again=${refuse}#morning`, { waitUntil: 'domcontentloaded' }), 20000);
        await quick(p2.waitForSelector('#rail-here .rh-item[href="#your-reading"]', { timeout: 15000 }), 16000);
        await p2.waitForTimeout(700); // long enough for a loop to show itself
        const names = await quick(p2.evaluate(() => [...document.querySelectorAll('#rail-here .rh-item')].map(a => a.textContent.trim())));
        assert.ok(!names.includes('Carried Off'), 'a note that is gone must not be offered');
        assert.ok(asked.length < 12, `asked for the note ${asked.length} times`);
        await quick(p2.locator('#places .place[href="#library"]').click());
        await quick(p2.waitForSelector('.page.library .shelf', { timeout: 10000 }));
      }
    } finally {
      await quick(p2.close(), 5000).catch(() => {});
    }
  });

  await runner.check('what you set while the app asks what changed elsewhere stays', async () => {
    let letGo, held; const wait = new Promise(done => { letGo = done; }), there = new Promise(done => { held = done; });
    await page.route(/\/api\/state(\?|$)/, async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const answer = await route.fetch(); // what the archive holds now
      held(); await wait;
      await route.fulfill({ response: answer });
    });
    await page.evaluate(async () => { const { store } = await import('/ui/js/store.js'); await store.set('test.words', 'first', { immediate: true }); window.refreshed = store.refresh(); });
    await there;
    await page.evaluate(async () => { const { store } = await import('/ui/js/store.js'); await store.set('test.words', 'second', { immediate: true }); });
    letGo();
    assert.equal(await page.evaluate(async () => { await window.refreshed; return (await import('/ui/js/store.js')).store.get('test.words'); }), 'second');
    await page.unroute(/\/api\/state(\?|$)/);
    // The archive is asked before it has been told of "third", is told while its answer is on the way, and the old answer comes last.
    let tell, told, came, ask; const telling = new Promise(done => { tell = done; }), after = new Promise(done => { told = done; }), asked = new Promise(done => { came = done; }), answers = new Promise(done => { ask = done; });
    await page.route(/\/api\/state(\?|$)/, async route => {
      if (route.request().method() !== 'GET') { if (!/"test\.words"/.test(route.request().postData() || '')) return route.continue(); await telling; await route.continue(); return told(); }
      const answer = await route.fetch(); came(); await answers;
      await route.fulfill({ response: answer });
    });
    await page.evaluate(async () => { const { store } = await import('/ui/js/store.js'); window.said = store.set('test.words', 'third', { immediate: true }); await Promise.resolve(); window.refreshed = store.refresh(); });
    await asked; tell(); await after; await page.evaluate(() => window.said); ask();
    assert.equal(await page.evaluate(async () => { await window.refreshed; return (await import('/ui/js/store.js')).store.get('test.words'); }), 'third');
    await page.unroute(/\/api\/state(\?|$)/);
    // A newer external write beats an older debounced local write that has not left the browser yet, and stays after the batch flushes.
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      store.set('last.testDebounced', 'stale-local');
    });
    await page.waitForTimeout(20);
    await putState('last.testDebounced', 'newer-remote');
    await page.evaluate(async () => {
      const { store } = await import('/ui/js/store.js');
      await store.refresh();
      await store.settled();
    });
    assert.equal(await page.evaluate(async () => (await import('/ui/js/store.js')).store.get('last.testDebounced')), 'newer-remote');
  });

  await runner.check('the bar waits under the pointer after Back, until you go on by keyboard', async () => {
    const p = await ctx.newPage(); p.setDefaultTimeout(15000); await p.setViewportSize({ width: 1024, height: 700 });
    p.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nopharos=1#library`); await p.waitForSelector('.page.library .shelf');
    const out = () => p.evaluate(() => { const r = document.getElementById('head').getBoundingClientRect(); return document.documentElement.dataset.railPeek === 'true' && r.right > 100; });
    const away = () => p.waitForFunction(() => !document.documentElement.dataset.railPeek);
    const back = async () => {
      await p.evaluate(() => { window.AX.go('#studio/ms-harbour-ledger/02'); }); await p.waitForSelector('.writing-page .cm-content');
      await p.evaluate(() => { window.AX.go('#library'); }); await p.waitForSelector('.page.library .shelf');
      if (!await out()) { await p.mouse.move(500, 300); await p.mouse.move(3, 350, { steps: 5 }); await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1); }
      await p.click('#back'); await p.waitForSelector('.writing-page .cm-content'); await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true'); await p.waitForTimeout(300);
      assert.ok(await out(), 'the bar is still under the pointer');
    };
    await back(); await p.keyboard.press('Escape'); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'after Esc it stays away');
    await back(); await p.keyboard.press('Control+\\'); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'after Ctrl \\ it stays away');
    await back(); await p.keyboard.press('Control+End'); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'after a chord (Ctrl+End) it leaves the page');
    await back(); await p.keyboard.press('Control+z'); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'after Ctrl+Z it leaves the page');
    await back(); await p.keyboard.press('Control+Alt+\\'); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'after AltGr (Ctrl+Alt+\\) it leaves the page');
    await back(); await p.keyboard.press('Alt+ArrowLeft'); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'after Alt+Left it leaves the page');
    await p.evaluate(() => { document.querySelector('.writing-page .cm-content')?.focus(); });
    await back(); await p.keyboard.type('Dusk. '); await away(); await p.waitForTimeout(300); assert.equal(await out(), false, 'what you write is not under it');
    assert.match(await p.textContent('.writing-page .cm-content'), /Dusk\. /, 'and every letter is kept');
    // Docked bar (1440x900) -> Back into Studio -> Ctrl+\ folds cleanly without leaving it peeking over the page
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.evaluate(() => { window.AX.go('#studio/ms-harbour-ledger/02'); }); await p.waitForSelector('.writing-page .cm-content');
    await p.evaluate(() => { window.AX.go('#library'); }); await p.waitForSelector('.page.library .shelf');
    await p.waitForFunction(() => !document.documentElement.dataset.railFolded);
    await p.click('#back'); await p.waitForSelector('.writing-page .cm-content');
    await p.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    await p.keyboard.press('Control+\\'); await away(); await p.waitForTimeout(300);
    assert.equal(await out(), false, 'docked Back followed by Ctrl \\ must not leave bar peeking');
    await p.close();
  });

  await runner.check('a note whose title differs from its file name shows its title in the bar, tree, and Morning at once', async () => {
    const titledPath = path.join(notesFolder, 'tide-tables.md');
    fs.writeFileSync(
      titledPath,
      '---\ntitle: Tide Tables of the North Coast\n---\n\nSpring lows fall two metres below the quay stone at dawn, leaving the outer reef bare.\n',
    );
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await putState('last.notes', 'Fieldwork/tide-tables.md');
    await putState('last.note', { path: 'Fieldwork/tide-tables.md', at: 132 });

    // 1. After a fresh start, the bar beside Notes shows the note's own title (not the file stem).
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.textContent?.trim() === 'Tide Tables of the North Coast',
      null,
      { timeout: 10000 },
    );

    // 2. Open the note (runs wasIn) -> the tree shows its title.
    await page.locator('#places .place[href="#human-memory"]').click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Fieldwork/tide-tables.md', null, { timeout: 10000 });
    await page.waitForSelector('#rail-here .nc-list a', { timeout: 10000 });
    const treeNames = await page.evaluate(() => [...document.querySelectorAll('#rail-here .nc-list a')].map(a => a.textContent.trim()));
    assert.ok(treeNames.includes('Tide Tables of the North Coast'), `tree must show note title, got ${JSON.stringify(treeNames)}`);
    assert.ok(!treeNames.includes('tide-tables'), `tree must not show file stem, got ${JSON.stringify(treeNames)}`);

    // 3. Leave the note to Library -> the bar beside Notes keeps the title at once (never switches to "tide-tables").
    await page.locator('#places .place[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    const resumeAfterLeave = await page.evaluate(() => document.querySelector('#places .rail-resume[data-resume="human-memory"]')?.textContent?.trim() || '');
    assert.equal(resumeAfterLeave, 'Tide Tables of the North Coast', 'left bar beside Notes must keep the note title after opening and leaving');

    // 4. Morning rail and Morning page both show the note's title (not "tide-tables").
    await page.locator('#head .wordmark').click();
    await page.waitForSelector('.page.morning', { timeout: 15000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#rail-here .rh-item')].some(a => a.textContent.trim() === 'Tide Tables of the North Coast'),
      null,
      { timeout: 10000 },
    );
    const morningInfo = await page.evaluate(() => ({
      rail: [...document.querySelectorAll('#rail-here .rh-item')].map(a => a.textContent.trim()),
      writingTitle: document.querySelector('[data-id="morning:writing"] .mn-of b')?.textContent?.trim() || null,
    }));
    assert.ok(morningInfo.rail.includes('Tide Tables of the North Coast'), `Morning rail must show note title: ${JSON.stringify(morningInfo)}`);
    assert.ok(!morningInfo.rail.includes('tide-tables'), `Morning rail must not show file stem: ${JSON.stringify(morningInfo)}`);
    if (morningInfo.writingTitle) {
      assert.equal(morningInfo.writingTitle, 'Tide Tables of the North Coast', 'Morning page must show note title instead of file stem');
    }
  });

  await runner.check('top-bar mode hides .rail-resume and .rail-fill completely', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=top&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    const vis = await page.evaluate(() =>
      [...document.querySelectorAll('#places .rail-resume, #places .rail-fill')].filter(el => getComputedStyle(el).display !== 'none').length,
    );
    assert.equal(vis, 0, 'resume/fill elements must stay hidden in top-bar mode');
  });

  await runner.check('fresh archive with unopened books does not name a book beside Reader until one is opened', async () => {
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-left-fresh-'));
    let freshSrv = null;
    const freshCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      for (const [id, title, author] of [['w-divine-comedy', 'The Divine Comedy', 'Dante Alighieri'], ['w-walden', 'Walden', 'Henry David Thoreau']]) {
        const bdir = path.join(freshDir, 'books', id);
        const textId = `t-${id.slice(2)}-1`;
        fs.mkdirSync(path.join(bdir, 'text'), { recursive: true });
        fs.writeFileSync(path.join(bdir, 'meta.json'), JSON.stringify({
          id, title, author, year: 1854, status: 'unread', progress: 0, timesRead: 0, lastOpened: null,
          acquired: '2026-01-01', heightMm: 210, spineMm: 24, pages: 40, textIds: [textId],
        }));
        fs.writeFileSync(path.join(bdir, 'text', '001.json'), JSON.stringify({
          id: textId, workId: id, n: 1, title: 'Chapter 1', short: 'Ch 1', label: 'Chapter 1', form: 'prose', words: 12,
          blocks: [
            { id: `${textId}:1`, kind: 'h', text: 'Chapter 1' },
            { id: `${textId}:2`, kind: 'p', text: `Opening lines of ${title} along the quiet shore.` },
          ],
          footnotes: [],
        }));
      }
      freshSrv = await startRealServer({ archiveDir: freshDir, keepArchive: true });
      await authenticateContext(freshCtx, freshSrv);
      const fp = await freshCtx.newPage();
      fp.on('pageerror', e => errors.push('fresh pageerror: ' + e.message));

      await fp.goto(`${freshSrv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nopharos=1&fresh#library`, { waitUntil: 'domcontentloaded' });
      await fp.waitForSelector('.page.library .shelf [id^="book-"]', { timeout: 15000 });
      await fp.waitForTimeout(300);

      const beforeOpen = await fp.evaluate(() => {
        const r = document.querySelector('#places .rail-resume[data-resume="reader"]');
        return { hidden: r?.hidden, text: r?.textContent?.trim() || '' };
      });
      assert.equal(beforeOpen.hidden, true, `fresh archive must not name an unopened book beside Reader, got ${JSON.stringify(beforeOpen)}`);
      assert.equal(beforeOpen.text, '', 'unopened Reader resume text must be empty');

      // Morning rail must not offer an unopened book under Pick up either
      await fp.goto(`${freshSrv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nopharos=1#morning`, { waitUntil: 'domcontentloaded' });
      await fp.waitForSelector('#rail-here .rh-item[href="#your-reading"]', { timeout: 15000 });
      const morningItems = await fp.evaluate(() => [...document.querySelectorAll('#rail-here .rh-item')].map(a => a.textContent.trim()));
      assert.ok(!morningItems.includes('The Divine Comedy'), `fresh Morning rail must not name unopened book: ${JSON.stringify(morningItems)}`);

      // Open Walden in Reader, then return to Library: Reader now names Walden
      await fp.evaluate(() => window.AX.go('#reader/w-walden'));
      await fp.waitForSelector('.book .blk', { timeout: 15000 });
      await fp.evaluate(() => window.AX.go('#library'));
      await fp.waitForSelector('.page.library .shelf', { timeout: 15000 });
      await fp.waitForFunction(() => {
        const r = document.querySelector('#places .rail-resume[data-resume="reader"]');
        return Boolean(r && !r.hidden && r.textContent.trim() === 'Walden');
      }, null, { timeout: 10000 });
    } finally {
      await freshCtx.close().catch(() => {});
      await freshSrv?.stop(false).catch(() => {});
      fs.rmSync(freshDir, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  await ctx.close();
  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true });
}

runner.finish();
