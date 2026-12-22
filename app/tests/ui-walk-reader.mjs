#!/usr/bin/env node
// Behaviour walk: Reader place through the screen only (no window.AX / internal access).
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  importEpubApi,
  selectSubstringInBlock,
  pressShortcut,
  waitForCondition,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

const longParas = [
  'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line.',
  'The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure.',
  ...Array.from({ length: 18 }, (_, i) =>
    `Paragraph ${i + 3}: Along the granite foreshore the sounding lead found twelve fathoms of cold water over clean shingle, and the lead-line was tallied at every half-cable.`
  ),
  'At the far end of the headland stands the iron beacon with its shuttered lamp waiting for dusk.',
];

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
  chapters: [
    { title: 'Chapter I. On Benchmarks', body: longParas },
    {
      title: 'Chapter II. White Paper',
      body: [
        'Nothing on a nautical chart speaks louder than an empty bay where soundings stop.',
        'A conscientious hydrographer leaves doubt visible rather than inventing a shoal.',
      ],
    },
  ],
});

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const workId = imported.work.id;
  const ch1Id = imported.texts[0];
  const ch2Id = imported.texts[1];

  // Seed one saved agent summon anchored to chapter 1 block 1 so left margin shows an agent gloss
  const summonsDir = path.join(srv.archiveDir, 'summons');
  fs.mkdirSync(summonsDir, { recursive: true });
  fs.writeFileSync(
    path.join(summonsDir, 's-fixture.json'),
    JSON.stringify({
      id: 's-fixture',
      date: '2026-12-20',
      surface: 'reader',
      agent: 'claude',
      anchor: { ref: `${ch1Id}:1`, quote: 'mark cut into stone' },
      prompt: 'What does the benchmark establish?',
      response: ['The stone mark sets a fixed datum before any measurement is taken.'],
      residue: { gloss: 'The stone mark sets a fixed datum before any measurement is taken.' },
    }, null, 2)
  );

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  // 1. Open from Library
  await runner.check('Reader: open book from Library', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-go .primary', { timeout: 6000 });
    await page.locator('.lib-go .primary').click();
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    const colText = await page.locator('.page.reader .column').innerText();
    if (!colText.includes('mark cut into stone')) throw new Error('Chapter 1 text missing in Reader');
  });

  // 2. Next/previous chapter by button and keys
  await runner.check('Reader: next and previous chapter by button and [ ] keys', async () => {
    const nav = page.locator(UI_SELECTORS.chapNav);
    await nav.waitFor({ state: 'visible', timeout: 5000 });
    await nav.getByRole('button', { name: /Next/i }).click();
    await page.waitForFunction(
      (id) => location.hash.includes(id) && document.querySelector('.page.reader .column')?.innerText.includes('nautical chart'),
      ch2Id,
      { timeout: 6000 }
    );
    await nav.getByRole('button', { name: /Prev/i }).click();
    await page.waitForFunction(
      (id) => location.hash.includes(id) && document.querySelector('.page.reader .column')?.innerText.includes('mark cut into stone'),
      ch1Id,
      { timeout: 6000 }
    );
    await pressShortcut(page, ']', { waitGuard: true });
    await page.waitForFunction(
      (id) => location.hash.includes(id) && document.querySelector('.page.reader .column')?.innerText.includes('nautical chart'),
      ch2Id,
      { timeout: 6000 }
    );
    await pressShortcut(page, '[', { waitGuard: true });
    await page.waitForFunction(
      (id) => location.hash.includes(id) && document.querySelector('.page.reader .column')?.innerText.includes('mark cut into stone'),
      ch1Id,
      { timeout: 6000 }
    );
  });

  // 3. Mark passage
  await runner.check('Reader: mark passage with M key saves to disk', async () => {
    await selectSubstringInBlock(page, '.column [data-block]:nth-of-type(1)', 'mark cut into stone');
    await page.waitForSelector('.selbar:not([hidden])', { timeout: 4000 });
    await pressShortcut(page, 'm', { waitGuard: true });
    await page.waitForSelector('mark.hl', { timeout: 6000 });
    const hlText = await page.locator('mark.hl').first().innerText();
    if (!hlText.includes('mark cut into stone')) throw new Error('Unexpected highlight text: ' + hlText);

    const notesFile = path.join(srv.archiveDir, 'notes', `${workId}.jsonl`);
    await waitForCondition(() => fs.existsSync(notesFile) && fs.readFileSync(notesFile, 'utf8').includes('mark cut into stone'),
      'Mark was not persisted to notes/<work-id>.jsonl');
  });

  // 4. Note with N, and margin placement (notes on right, agents on left)
  await runner.check('Reader: note with N appears in right margin and agent gloss in left margin', async () => {
    await selectSubstringInBlock(page, '.column [data-block]:nth-of-type(2)', 'measuring twice across the grey channel');
    await pressShortcut(page, 'n', { waitGuard: true });
    const ta = page.locator('.note.writing textarea.note-input');
    await ta.waitFor({ state: 'visible', timeout: 5000 });
    await ta.fill('Check Admiralty tide datum for 1894.');
    await ta.press('Enter');

    await page.waitForFunction(
      () => document.querySelector('.margin.right .note:not(.writing) .nt')?.innerText.includes('Admiralty tide datum'),
      undefined,
      { timeout: 6000 }
    );

    // Check margins: notes on right, agents on left
    const rightHasNote = await page.locator('.margin.right .note').count();
    const leftText = await page.locator('.margin.left').innerText();
    if (rightHasNote < 1) throw new Error('Expected saved note in .margin.right');
    if (!leftText.includes('fixed datum')) throw new Error('Expected agent gloss in .margin.left, got: ' + leftText);
    const boxes = await page.evaluate(() => {
      const l = document.querySelector('.margin.left')?.getBoundingClientRect();
      const c = document.querySelector('.column')?.getBoundingClientRect();
      const r = document.querySelector('.margin.right')?.getBoundingClientRect();
      return { l: l?.left, c: c?.left, r: r?.left };
    });
    if (!(boxes.l < boxes.c && boxes.c < boxes.r)) {
      throw new Error(`Expected left < column < right margins, got ${JSON.stringify(boxes)}`);
    }
  });

  // 5. Edit a note & verify disk + reload persistence
  await runner.check('Reader: edit note persists to disk and survives reload', async () => {
    const noteCard = page.locator('.margin.right .note').first();
    await noteCard.hover();
    await noteCard.getByRole('button', { name: /Edit/i }).click();
    const ta = page.locator('.margin.right .note textarea.note-input').first();
    await ta.fill('Revised: compare with the 1857 ledger.');
    await ta.press('Enter');

    await page.waitForFunction(
      () => document.querySelector('.margin.right .note .nt')?.innerText.includes('1857 ledger'),
      undefined,
      { timeout: 6000 }
    );

    const notesFile = path.join(srv.archiveDir, 'notes', `${workId}.jsonl`);
    await waitForCondition(() => fs.readFileSync(notesFile, 'utf8').includes('1857 ledger'),
      'Edited note not saved on disk');

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.margin.right .note .nt', { timeout: 6000 });
    const afterReload = await page.locator('.margin.right .note .nt').first().innerText();
    if (!afterReload.includes('1857 ledger')) throw new Error('Edited note lost after reload');
    const hlCount = await page.locator('mark.hl').count();
    if (hlCount < 2) throw new Error(`Expected >=2 marks after reload, got ${hlCount}`);
  });

  // 6. Jump to a note with ?at=
  await runner.check('Reader: jump to a note with ?at= scrolls to and flashes it', async () => {
    // Create a note on the last paragraph so ?at= must scroll down to it
    await page.evaluate(() => {
      const sc = document.querySelector('#main .scroller');
      if (sc) sc.scrollTop = sc.scrollHeight;
    });
    await selectSubstringInBlock(page, '.column [data-block]:last-of-type', 'iron beacon with its shuttered lamp');
    await pressShortcut(page, 'n', { waitGuard: true });
    const ta = page.locator('.note.writing textarea.note-input');
    await ta.waitFor({ state: 'visible', timeout: 5000 });
    await ta.fill('Bottom headland beacon note.');
    await ta.press('Enter');
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('.margin.right .note .nt')).some(n => n.textContent.includes('Bottom headland beacon')),
      undefined,
      { timeout: 6000 }
    );

    const annId = await page.evaluate(() => {
      const notes = Array.from(document.querySelectorAll('.margin.right .note'));
      const hit = notes.find(n => n.textContent.includes('Bottom headland beacon'));
      return hit ? hit.dataset.a : null;
    });
    if (!annId) throw new Error('Could not find data-a id for bottom note');

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 6000 });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#reader/${ch1Id}?at=${annId}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await page.waitForFunction(
      (id) => {
        const sc = document.querySelector('#main .scroller');
        const flashed = document.querySelector(`mark.flash[data-a~="${id}"], .note.flash[data-a="${id}"]`);
        return sc && sc.scrollTop > 200 && flashed !== null;
      },
      annId,
      { timeout: 6000 }
    );
  });

  // 7. Scroll position remembered when coming back
  await runner.check('Reader: scroll position is remembered when coming back', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library', { timeout: 6000 });
    await page.locator('#places a[href="#reader"]').click();
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

    // Scroll with real mouse wheel over the reading column
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 500);
    await page.waitForFunction(
      () => {
        const sc = document.querySelector('#main .scroller');
        return sc && sc.scrollTop >= 300;
      },
      undefined,
      { timeout: 6000 }
    );

    // Wait for the server to have this very position: an earlier check left one of its own there
    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers });
      if (!res.ok) return false;
      const data = await res.json();
      const st = data.state || data;
      const top = await page.locator('#main .scroller').evaluate(s => Math.round(s.scrollTop));
      await page.waitForTimeout(100);
      const still = await page.locator('#main .scroller').evaluate(s => Math.round(s.scrollTop));
      return top >= 300 && top === still && st['scroll.' + ch1Id] === top;
    }, `Server /api/state did not save scroll.${ch1Id}`, 8000);

    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library', { timeout: 6000 });

    await page.locator('#places a[href="#reader"]').click();
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await page.waitForFunction(
      () => {
        const sc = document.querySelector('#main .scroller');
        return sc && sc.scrollTop >= 300;
      },
      undefined,
      { timeout: 6000 }
    );
  });

  // 8. Delete a mark and delete a note
  await runner.check('Reader: delete a bare mark and delete a note', async () => {
    await page.evaluate(() => {
      const sc = document.querySelector('#main .scroller');
      if (sc) sc.scrollTop = 0;
    });
    // Click bare mark ("mark cut into stone") to open mark card and click Remove mark
    const bareMark = page.locator('mark.hl', { hasText: 'mark cut into stone' }).first();
    await bareMark.click();
    const removeBtn = page.getByRole('button', { name: /Remove mark/i });
    await removeBtn.waitFor({ state: 'visible', timeout: 5000 });
    await removeBtn.click();
    await page.waitForFunction(
      () => !Array.from(document.querySelectorAll('mark.hl')).some(m => m.textContent.includes('mark cut into stone')),
      undefined,
      { timeout: 6000 }
    );

    // Delete the 1857 ledger note
    const noteCard = page.locator('.margin.right .note', { hasText: '1857 ledger' }).first();
    await noteCard.hover();
    await noteCard.getByRole('button', { name: /Delete/i }).click();
    await page.waitForFunction(
      () => !Array.from(document.querySelectorAll('.margin.right .note')).some(n => n.textContent.includes('1857 ledger')),
      undefined,
      { timeout: 6000 }
    );

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    const remainingText = await page.locator('.margin.right').innerText();
    if (remainingText.includes('1857 ledger')) throw new Error('Deleted note returned after reload');
    const bareStillThere = await page.locator('mark.hl', { hasText: 'mark cut into stone' }).count();
    if (bareStillThere > 0) throw new Error('Deleted mark returned after reload');
  });

  await runner.check('Reader: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
