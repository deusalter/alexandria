#!/usr/bin/env node
// Behaviour walk: Reader place through the screen only (no window.AX / internal access).
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  importEpubApi,
  selectSubstringInBlock,
  pressShortcut,
  waitForCondition,
  authenticateContext,
  nav,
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

  // Explicitly select scrolled mode for this scrolled-Reader walk
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'type', value: { turned: false } }),
  });

  // 1. Open from Library
  await runner.check('Reader: open book from Library', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.shelf [role=option]', { timeout: 6000 });
    await page.locator('.shelf [role=option]').first().click();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open', { timeout: 6000 });
    await page.locator('.lib-flap .lib-flap-open').click();
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    const colText = (await page.locator('.page.reader .column').first().innerText()).replaceAll('\u00ad', '');
    if (!colText.includes('mark cut into stone')) throw new Error('Chapter 1 text missing in Reader');
  });

  // 2. Another chapter from the contents, and the next and previous by keys
  const contents = async (title) => {
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    await page.locator('.page-panel .pp-row.chapter', { hasText: title }).click();
  };
  const reading = (id, words) => page.waitForFunction(
    ([i, w]) => location.hash.includes(i) && document.querySelector(`.page.reader[data-text="${i}"] .column`)?.innerText.replaceAll('\u00ad', '').includes(w),
    [id, words],
    { timeout: 6000 }
  );
  await runner.check('Reader: another chapter from the contents, and by the [ ] keys', async () => {
    await contents('White Paper');
    await reading(ch2Id, 'nautical chart');
    await contents('On Benchmarks');
    await reading(ch1Id, 'mark cut into stone');
    await pressShortcut(page, ']', { waitGuard: true });
    await reading(ch2Id, 'nautical chart');
    await pressShortcut(page, '[', { waitGuard: true });
    await reading(ch1Id, 'mark cut into stone');
  });

  // A note is written where it stands, and saved as it is written.
  const writeNote = async (text) => {
    await page.waitForFunction(() => document.activeElement?.closest('.note'), undefined, { timeout: 5000 });
    await page.keyboard.type(text);
    await page.keyboard.press('Escape');
  };

  // 3. Mark passage
  await runner.check('Reader: mark passage with M key saves to disk', async () => {
    await selectSubstringInBlock(page, `[data-block="${ch1Id}:1"]`, 'mark cut into stone');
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
    await selectSubstringInBlock(page, `[data-block="${ch1Id}:2"]`, 'measuring twice across the grey channel');
    await pressShortcut(page, 'n', { waitGuard: true });
    await writeNote('Check Admiralty tide datum for 1894.');

    await page.waitForFunction(
      () => document.querySelector('.margin.right .note .nt')?.innerText.includes('Admiralty tide datum'),
      undefined,
      { timeout: 6000 }
    );

    // Check margins: notes on right, agents on left
    const rightHasNote = await page.locator('.margin.right .note').count();
    const leftText = await page.locator('.margin.left').first().innerText();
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
    await noteCard.locator('.nt').click();
    await page.keyboard.press('Control+a');
    await writeNote('Revised: compare with the 1857 ledger.');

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
      const sc = document.querySelector('#main .page-run');
      if (sc) sc.scrollTop = sc.scrollHeight;
    });
    await selectSubstringInBlock(page, `[data-block="${ch1Id}:${longParas.length}"]`, 'iron beacon with its shuttered lamp');
    await pressShortcut(page, 'n', { waitGuard: true });
    await writeNote('Bottom headland beacon note.');
    const notesFile = path.join(srv.archiveDir, 'notes', `${workId}.jsonl`);
    await waitForCondition(() => fs.readFileSync(notesFile, 'utf8').includes('Bottom headland beacon'), 'Note was not kept');
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('.margin.right .note[data-a^="a-"] .nt')).some(n => n.textContent.includes('Bottom headland beacon')),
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
        const sc = document.querySelector('#main .page-run');
        const flashed = document.querySelector(`mark.flash[data-a~="${id}"], .note.flash[data-a="${id}"]`);
        return sc && sc.scrollTop > 200 && flashed !== null;
      },
      annId,
      { timeout: 6000 }
    );
  });

  // 7. Scroll position remembered when coming back
  await runner.check('Reader: scroll position is remembered when coming back', async () => {
    await nav.place(page, '#library');
    await page.waitForSelector('.page.library', { timeout: 6000 });
    await nav.place(page, '#reader');
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

    // Scroll with real mouse wheel over the reading column
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, -400);
    await page.waitForFunction(
      () => {
        const sc = document.querySelector('#main .page-run');
        return sc && sc.scrollTop >= 300;
      },
      undefined,
      { timeout: 6000 }
    );

    // Wait for the server to have the paragraph at the head of the page
    let head = null;
    await waitForCondition(async () => {
      const seen = async () => page.evaluate(() => {
        const top = document.querySelector('#main .page-run').getBoundingClientRect().top;
        return [...document.querySelectorAll('.page.reader .column [data-block]')].find((b) => b.getBoundingClientRect().bottom > top + 4)?.dataset.block;
      });
      head = await seen();
      const res = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers });
      if (!res.ok) return false;
      const data = await res.json(), kept = (data.state || data)['place.' + workId];
      return head === await seen() && kept?.textId === ch1Id && kept.block === head;
    }, `Server /api/state did not save place.${workId}`, 8000);

    await nav.place(page, '#library');
    await page.waitForSelector('.page.library', { timeout: 6000 });

    await nav.place(page, '#reader');
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await nav.hide(page);
    await page.waitForFunction(
      (id) => {
        const top = document.querySelector('#main .page-run')?.getBoundingClientRect().top, b = document.querySelector(`[data-block="${id}"]`)?.getBoundingClientRect();
        return b && b.top < top + 40 && b.bottom > top;
      },
      head,
      { timeout: 6000 }
    );
  });

  // 8. Delete a mark and delete a note
  await runner.check('Reader: delete a bare mark and delete a note', async () => {
    await page.evaluate(() => {
      const sc = document.querySelector('#main .page-run');
      if (sc) sc.scrollTop = 0;
    });
    // Click bare mark ("mark cut into stone") to open mark card and click Remove mark
    const bareMark = page.locator('mark.hl', { hasText: 'mark cut into stone' }).first();
    await bareMark.click();
    const removeBtn = page.locator('.selbar').getByRole('button', { name: 'Remove' });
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
    await noteCard.getByRole('button', { name: 'Remove' }).click();
    await page.waitForFunction(
      () => !Array.from(document.querySelectorAll('.margin.right .note')).some(n => n.textContent.includes('1857 ledger')),
      undefined,
      { timeout: 6000 }
    );

    const notesFile = path.join(srv.archiveDir, 'notes', `${workId}.jsonl`);
    await waitForCondition(() => !/1857 ledger|mark cut into stone/.test(fs.readFileSync(notesFile, 'utf8')), 'Removed note or mark is still on disk');
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    const remainingText = await page.locator('.margin.right').first().innerText();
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
