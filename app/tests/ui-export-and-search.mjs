#!/usr/bin/env node
// UI test: standalone #export/<id> stops when saving fails; Search fixes (export all-small title,
// Ctrl+O / Ctrl+K separate queries, >4 marks deduplication & true counts, CRLF Lately preview &
// stale-chapter fallback, together() proximity bonus when all words match, and listbox ARIA).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null, browser = null;

try {
  // 1. Direct unit check for match.js together() bonus when all words are found
  await runner.check('match.js together() gives proximity bonus when all words are found', async () => {
    const { loosely, telltale, nearly, fold } = await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'ui', 'js', 'match.js')).href);
    const words = loosely('albatross lantern harbor');
    const tale = telltale(words, [2, 2, 400], 1000);
    const fullClose = [fold('The albatross passed the lantern above the harbor at midnight.')];
    const partialClose = [fold('The albatross passed the lantern in silence.')];
    const fullSpread = [fold('The albatross flew north. ' + 'Quiet sea miles passed without sign or sound. '.repeat(7) + 'The lantern burned near the harbor.')];
    const rFull = nearly(tale, '', fullClose, '');
    const rPartial = nearly(tale, '', partialClose, '');
    const rSpread = nearly(tale, '', fullSpread, '');
    assert.ok(rFull && rPartial && rSpread, 'all three candidates should match');
    assert.ok(rFull.score > rPartial.score, `full close (${rFull.score.toFixed(3)}) must outrank partial close (${rPartial.score.toFixed(3)})`);
    assert.ok(rFull.score > rSpread.score, `full close (${rFull.score.toFixed(3)}) must outrank full spread (${rSpread.score.toFixed(3)})`);
  });

  srv = await startRealServer({ env: { ALEXANDRIA_AGENTS: 'none' } });
  const api = async (p, opts = {}) => {
    const r = await fetch(`${srv.baseUrl}${p}`, {
      ...opts,
      headers: { ...srv.headers, ...(opts.headers || {}) },
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`${opts.method || 'GET'} ${p} -> ${r.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  };

  // Seed a 6-chapter EPUB mentioning "albatross" in every chapter so we can mark 5 of 6
  const epub = createSampleEpub({
    title: 'Albatross Voyages',
    author: 'Herman Tester',
    year: '1851',
    chapters: Array.from({ length: 6 }, (_, i) => ({
      title: `Chapter ${i + 1}. Watch ${i + 1}`,
      body: [
        `Chapter ${i + 1} opening paragraph with enough text to serve as the first-chapter fallback excerpt in Search previews when a saved place is stale.`,
        `On watch ${i + 1}, the albatross circled above the lantern in the grey southern swell.`,
      ],
    })),
  });
  const imp = await importEpubApi(srv.baseUrl, epub, 'albatross.epub', srv.token);
  const workId = imp.work?.id || imp.id;
  const { texts } = await api(`/api/works/${encodeURIComponent(workId)}/texts?include=blocks`);
  assert.equal(texts.length, 6, 'expected 6 chapters');

  // Create 5 marks (chapters 1..5) leaving chapter 6 unmarked
  for (let i = 0; i < 5; i++) {
    const t = texts[i];
    const b = t.blocks[1];
    await api('/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId,
        textId: t.id,
        block: b.id,
        kind: 'highlight',
        quote: b.text,
        note: `Mark ${i + 1} about albatross`,
        start: 0,
        end: b.text.length,
      }),
    });
  }

  // Create two manuscripts: "Who We Are" (all small words, CRLF chapter on disk) and "The Whale"
  const { manuscript: whoMs } = await api('/api/manuscripts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Who We Are', kind: 'novel' }),
  });
  await api('/api/manuscripts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'The Whale', kind: 'novel' }),
  });

  // Create chapter 1, then overwrite its file on disk with CRLF and restart server so rawText preserves \r\n
  const crlfBody = 'FIRST_CRLF_PARAGRAPH must stay out of second-paragraph preview.\r\n\r\nSECOND_CRLF_PARAGRAPH is where the writer stopped.\r\n\r\nTHIRD_CRLF_PARAGRAPH follows after.\r\n';
  await api(`/api/manuscripts/${encodeURIComponent(whoMs.id)}/chapters/1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Opening', text: crlfBody }),
  });
  const chMeta = JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'manuscripts', whoMs.id, 'manuscript.json'), 'utf8'));
  const chFile = path.join(srv.archiveDir, 'manuscripts', whoMs.id, chMeta.chapters[0].file || '01.md');
  fs.writeFileSync(chFile, crlfBody, 'utf8');

  // Also add a note so Ctrl+O has notes to show
  const noteDir = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(noteDir, { recursive: true });
  fs.writeFileSync(path.join(noteDir, 'Beta Note.md'), '# Beta Note\n\nNotes for Ctrl+O.\n', 'utf8');

  srv = await srv.restart();
  const api2 = async (p, opts = {}) => {
    const r = await fetch(`${srv.baseUrl}${p}`, {
      ...opts,
      headers: { ...srv.headers, ...(opts.headers || {}) },
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`${opts.method || 'GET'} ${p} -> ${r.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  };

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));

  const pressCtrlO = () => page.evaluate(() => {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
  });
  const pressCtrlK = () => page.evaluate(() => {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true }));
  });

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');

  // 2. Search "export who we are" finds "Who We Are" while "export the" does not match "The Whale"
  await runner.check('Search "export who we are" finds Export for "Who We Are" without matching "export the"', async () => {
    await page.keyboard.press('Control+k');
    const inp = page.locator('#finder input');
    await inp.waitFor({ state: 'visible' });
    await inp.fill('export who we are');
    await page.waitForSelector('#hits[aria-busy=false]');
    const hits = await page.locator('#hits .fi-hit').allInnerTexts();
    assert.ok(hits.some((t) => /Export/i.test(t) && /Who We Are/i.test(t)), `expected Export Who We Are, got: ${JSON.stringify(hits)}`);

    await inp.fill('export the');
    await page.waitForSelector('#hits[aria-busy=false]');
    const theHits = await page.locator('#hits .fi-hit').allInnerTexts();
    assert.ok(!theHits.some((t) => /Export/i.test(t) && /The Whale/i.test(t)), `"export the" should not match Export The Whale: ${JSON.stringify(theHits)}`);
    await page.keyboard.press('Escape');
  });

  // 3. Ctrl+O and Ctrl+K keep their own words apart
  await runner.check('Ctrl+O and Ctrl+K keep their queries separate across F2 Commands and direct switching', async () => {
    await page.keyboard.press('Control+k');
    const inp = page.locator('#finder input');
    await inp.waitFor({ state: 'visible' });
    await inp.fill('alpha');
    // F2 (Commands) -> Ctrl+O -> Esc -> Ctrl+K keeps "alpha"
    await page.keyboard.press('F2');
    await page.waitForTimeout(100);
    await pressCtrlO();
    await page.waitForFunction(() => document.querySelector('#finder input')?.placeholder === 'Open a note');
    assert.equal(await inp.inputValue(), '', 'Ctrl+O should open blank');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
    await page.keyboard.press('Control+k');
    await inp.waitFor({ state: 'visible' });
    assert.equal(await inp.inputValue(), 'alpha', 'Ctrl+K query should survive Commands -> Ctrl+O -> Esc');

    // Ctrl+K ("alpha") -> Esc -> Ctrl+O ("beta") -> Ctrl+K restores "alpha"
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
    await pressCtrlO();
    await inp.waitFor({ state: 'visible' });
    await inp.fill('beta');
    await pressCtrlK();
    await page.waitForFunction(() => document.querySelector('#finder input')?.placeholder === 'Search');
    assert.equal(await inp.inputValue(), 'alpha', 'switching Ctrl+O -> Ctrl+K must restore Ctrl+K query, not leak beta');

    // Clear Ctrl+K -> Esc -> Ctrl+O ("beta") -> Ctrl+K stays blank
    await inp.fill('');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
    await pressCtrlO();
    await inp.waitFor({ state: 'visible' });
    await inp.fill('beta');
    await pressCtrlK();
    await page.waitForFunction(() => document.querySelector('#finder input')?.placeholder === 'Search');
    assert.equal(await inp.inputValue(), '', 'switching Ctrl+O -> Ctrl+K when Search was blank must not leak beta');
    await page.keyboard.press('Escape');
  });

  // 4. Marks deduplication (>4 marks), true counts, and listbox ARIA (only options in listbox)
  await runner.check('Marks beyond the 4th do not repeat under In books, counts match, and listbox owns only options', async () => {
    await page.keyboard.press('Control+k');
    const inp = page.locator('#finder input');
    await inp.waitFor({ state: 'visible' });
    await inp.fill('albatross');
    await page.waitForSelector('#hits[aria-busy=false]');

    const state = await page.evaluate(() => {
      const groups = Object.fromEntries(
        [...document.querySelectorAll('#hits .fi-group[data-kind]')].map((b) => [b.dataset.kind, b.dataset.count])
      );
      const inBooks = [...document.querySelectorAll('#hits .fi-hit[aria-description="In books"]')].map((el) => el.innerText.replace(/\s+/g, ' ').trim());
      const listbox = document.querySelector('#finder [role="listbox"]');
      const nonOptionChildren = listbox ? [...listbox.children].filter((el) => el.getAttribute('role') !== 'option').length : -1;
      const ownedIds = (listbox?.getAttribute('aria-owns') || '').trim().split(/\s+/).filter(Boolean);
      const allOwnedAreOptions = ownedIds.length > 0 && ownedIds.every((id) => document.getElementById(id)?.getAttribute('role') === 'option');
      const buttonsInsideListbox = listbox ? listbox.querySelectorAll('button').length : -1;
      const fieldControls = document.querySelector('#finder input')?.getAttribute('aria-controls');
      return { groups, inBooks, listboxId: listbox?.id, fieldControls, nonOptionChildren, allOwnedAreOptions, buttonsInsideListbox };
    });

    assert.equal(state.groups.marked, '5', `Marked count should be 5, got ${JSON.stringify(state.groups)}`);
    assert.equal(state.groups.words, '1', `In books count should be 1 (excluding 5 marked chapters), got ${JSON.stringify(state.groups)}`);
    assert.equal(state.inBooks.length, 1, `In books should list only chapter 6, got ${JSON.stringify(state.inBooks)}`);
    assert.match(state.inBooks[0], /watch 6/i, `remaining In books hit should be Watch 6, got ${state.inBooks[0]}`);

    // Narrow to In books alone: all 6 book passages are available when you ask for In books by itself
    await page.locator('#hits .fi-group[data-kind="words"]').click();
    await page.waitForSelector('#hits .fi-back');
    const narrowed = await page.locator('#hits .fi-hit').allInnerTexts();
    assert.equal(narrowed.length, 6, `narrowed In books should show all 6 book passages, got ${JSON.stringify(narrowed)}`);
    assert.ok(narrowed.some((r) => /watch 6/i.test(r)), `narrowed In books should include Watch 6: ${JSON.stringify(narrowed)}`);

    // Check ARIA listbox strictly owns only options and no buttons live inside [role="listbox"]
    assert.equal(state.fieldControls, state.listboxId, 'combobox aria-controls should target the listbox');
    assert.equal(state.nonOptionChildren, 0, 'listbox must have zero non-option DOM children');
    assert.equal(state.buttonsInsideListbox, 0, 'listbox must contain zero buttons');
    assert.ok(state.allOwnedAreOptions, 'listbox aria-owns must reference only role="option" elements');

    const ariaTree = await page.locator('#finder').ariaSnapshot();
    const ariaLines = ariaTree.split('\n');
    const lbIdx = ariaLines.findIndex((l) => /^\s*- listbox "Found":/.test(l));
    assert.ok(lbIdx >= 0, `expected listbox in ARIA snapshot:\n${ariaTree}`);
    const lbIndent = ariaLines[lbIdx].match(/^(\s*)/)[1].length;
    const lbChildren = [];
    for (let k = lbIdx + 1; k < ariaLines.length; k++) {
      const ind = ariaLines[k].match(/^(\s*)/)[1].length;
      if (ind <= lbIndent) break;
      lbChildren.push(ariaLines[k]);
    }
    const lbBody = lbChildren.join('\n');
    assert.ok(!/button /.test(lbBody), `listbox in ARIA tree must contain no buttons:\n${lbBody}`);
    assert.ok(/option /.test(lbBody), `listbox in ARIA tree must contain options:\n${lbBody}`);

    await page.keyboard.press('Escape');
  });

  // 5. Lately preview for CRLF Studio chapter and stale book textId fallback
  await runner.check('Lately preview splits CRLF Studio chapters cleanly and stale book chapters fall back to chapter 1', async () => {
    const secondAt = 1 + 4 + 'Opening'.length + crlfBody.indexOf('SECOND_CRLF_PARAGRAPH') + 10;
    await api2('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'place.' + whoMs.id, value: { kind: 'chapter', n: 1, at: secondAt }, seq: 50 }),
    });
    await api2('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'place.' + workId, value: { textId: 't-stale-chapter-999', block: 'b-999', book: 0.4 }, seq: 51 }),
    });
    await api2('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'lately.book', value: { at: '#reader/t-stale-chapter-999', work: workId, title: 'Old Chapter' }, seq: 52 }),
    });
    await api2('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'lately', value: [`#studio/${whoMs.id}/01`, '#reader/t-stale-chapter-999'], seq: 53 }),
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library');
    await page.keyboard.press('Control+k');
    const inp = page.locator('#finder input');
    await inp.waitFor({ state: 'visible' });
    await inp.fill('');
    await page.waitForSelector('#hits .fi-hit');

    // Select the Who We Are chapter row in Lately and check CRLF preview
    const studioRow = page.locator('#hits .fi-hit', { hasText: 'Who We Are' }).first();
    await studioRow.waitFor({ state: 'visible' });
    const studioIdx = Number(await studioRow.getAttribute('data-i'));
    for (let k = 0; k < studioIdx; k++) await page.keyboard.press('ArrowDown');
    await waitForCondition(async () => /SECOND_CRLF_PARAGRAPH/.test(await page.locator('.fi-see').innerText()), 'expected SECOND_CRLF_PARAGRAPH in Lately preview');
    const crlfPreview = await page.locator('.fi-see .fi-text').first().innerText();
    assert.ok(!/FIRST_CRLF_PARAGRAPH/.test(crlfPreview), `CRLF preview leaked earlier paragraph: ${crlfPreview}`);

    // Select the stale-chapter Albatross Voyages row in Lately and check chapter 1 fallback
    const bookRow = page.locator('#hits .fi-hit', { hasText: 'Albatross Voyages' }).first();
    await bookRow.waitFor({ state: 'visible' });
    await bookRow.hover();
    await waitForCondition(
      async () => /Chapter 1 opening paragraph/.test(await page.locator('.fi-see').innerText()),
      'stale Lately chapter did not fall back to chapter 1 excerpt',
    );

    // Also search "Voyages" (matches book title only, no passage match) and verify sample() falls back to chapter 1
    await inp.fill('Voyages');
    await page.waitForSelector('#hits[aria-busy=false] .fi-hit');
    await waitForCondition(
      async () => /Chapter 1 opening paragraph/.test(await page.locator('.fi-see').innerText()),
      'stale book sample() did not fall back to chapter 1 excerpt',
    );
    await page.keyboard.press('Escape');
  });

  // 6. Standalone #export/<id> stops when draft.save() fails, with the same words as Studio press
  await runner.check('Standalone #export/<id> stops preview and Save when saving fails', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#studio/${encodeURIComponent(whoMs.id)}/01`, { waitUntil: 'load' });
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForTimeout(300);

    let exportPosts = 0;
    await page.route('**/api/export/manuscript/*', (r) => { exportPosts++; return r.continue(); });
    await page.route('**/api/manuscripts/*/draft', (r) => r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Disk locked' }),
    }));

    await page.locator('.writing-page .cm-content').click();
    await page.keyboard.type('UNSAVED_CHANGE_MARKER ');
    await page.waitForTimeout(200);

    // Navigate directly to standalone #export/<id>
    await page.evaluate((id) => window.AX.go('#export/' + id), whoMs.id);
    await page.waitForSelector('.press');
    await waitForCondition(
      async () => (await page.locator('.press').innerText()).includes('The pages could not be drawn. Your latest changes could not be saved.'),
      'standalone export did not stop with save-failure message on load',
    );
    assert.equal(await page.locator('.press iframe.press-frame').count(), 0, 'preview iframe must not load when save fails');

    // Clicking Save while still unsaved must also refuse with the exact same words and never POST export
    await page.locator('.press button.primary').click();
    await waitForCondition(
      async () => (await page.locator('.press').innerText()).includes('Your latest changes could not be saved.'),
      'standalone export Save did not refuse with save-failure message',
    );
    assert.equal(exportPosts, 0, 'export endpoint must not be called when save failed');

    // Once the archive answers again, clicking Save flushes the unsent words and proceeds cleanly
    await page.unroute('**/api/manuscripts/*/draft');
    await page.locator('.press button.primary').click();
    await waitForCondition(() => exportPosts === 1, 'export should proceed once save succeeds');
    await page.unroute('**/api/export/manuscript/*');
  });

  await runner.check('No page errors', () => assert.deepEqual(errors, []));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
