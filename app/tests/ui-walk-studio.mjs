#!/usr/bin/env node
// Behaviour walk: Studio place through the screen only (no window.AX / internal access).
import fs from 'node:fs';
import path from 'node:path';
import {
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  MOCK_AGENTS,
  makeSse,
  waitForCondition,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

// Every chapter's file, as it lies in the archive.
const files = () => { const root = path.join(srv.archiveDir, 'manuscripts'); return fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }).filter(f => /\.md$/.test(f) && !/versions/.test(f)).map(f => fs.readFileSync(path.join(root, f), 'utf8')) : []; };
const text = page => page.locator(UI_SELECTORS.editor).innerText();
const foot = (page, words) => page.waitForFunction(w => document.querySelector('.read-place')?.innerText.replace(/\s+/g, ' ').includes(w), words, { timeout: 20000 })
  .catch(async () => { throw new Error(`The foot does not say “${words}”: ` + await page.evaluate(() => JSON.stringify({ address: location.hash, foot: document.querySelector('.read-foot')?.outerHTML, on: document.activeElement?.className }))); });
// The tools step back while you write, and come when the pointer moves.
const move = async page => { await page.mouse.move(400, 300); await page.mouse.move(500, 420, { steps: 4 }); await page.waitForSelector('.desk-host:not(.away)'); };

const VERBATIM_TEXT = [
  'The winter sea lay flat under grey cloud — "not a ripple", he wrote.',
  '',
  'Second paragraph with *italic* words, numbers 1894–1902, and trailing cadence.',
].join('\n');

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.route('**/api/agents', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(MOCK_AGENTS),
  }));

  // 1. New manuscript
  await runner.check('Studio: create a new manuscript from empty state', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#studio`, { waitUntil: 'load' });
    await page.getByRole('textbox', { name: 'Title' }).fill('The Sounding Ledger');
    await page.getByRole('textbox', { name: 'Title' }).press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#studio/') && document.activeElement?.closest('.cm-content') && !document.querySelector('.blank-table'));
    if (!page.url().includes('#studio/')) throw new Error('Expected #studio/ hash after creating manuscript');
  });

  // 2. Name the chapter, write, live word count, saved verbatim
  await runner.check('Studio: name the chapter, write, and the file holds exactly what you wrote', async () => {
    await page.waitForFunction(() => document.activeElement?.closest('.cm-content'));
    // You begin in the text; the name is given by pressing its place, once the page has come to rest.
    await page.evaluate(() => new Promise((done) => { let was = null, still = 0; const look = () => { const top = document.querySelector('.writing-page .unnamed')?.getBoundingClientRect().top; still = top === was ? still + 1 : 0; was = top; if (still > 20) done(); else requestAnimationFrame(look); }; look(); }));
    await page.locator('.writing-page .unnamed').first().click();
    await page.keyboard.type('The Flat Sea');
    await page.keyboard.press('Enter');
    await page.evaluate(t => navigator.clipboard.writeText(t), VERBATIM_TEXT);
    await page.keyboard.press('Control+v');
    await foot(page, 'The Flat Sea');
    await page.waitForFunction(() => document.querySelector('.read-n')?.textContent === '24 words', undefined, { timeout: 6000 });
    await waitForCondition(() => files().includes(VERBATIM_TEXT), 'The file does not hold what was written: ' + JSON.stringify(files()));
  });

  // 3. New chapter & switch chapters
  await runner.check('Studio: a new chapter, and from one to the other by click and by keys', async () => {
    await page.keyboard.press('Alt+c');
    await page.getByRole('button', { name: 'New chapter' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.desk-panel .pp-row.chapter').length === 2, undefined, { timeout: 6000 });
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.desk-panel', { state: 'hidden' });
    await page.locator(UI_SELECTORS.editor).focus();
    await page.keyboard.press('Alt+PageUp');
    await foot(page, 'The Flat Sea');
    await page.keyboard.press('Alt+PageDown');
    await foot(page, 'Chapter 2');
    await page.keyboard.type('Chapter two opens at low water.');
    await waitForCondition(() => files().includes('Chapter two opens at low water.'), 'The second chapter never reached the disk: ' + JSON.stringify(files()));
    await move(page);
    await page.getByRole('button', { name: 'Contents' }).click();
    await page.locator('.desk-panel .pp-row', { hasText: 'The Flat Sea' }).click();
    await foot(page, 'The Flat Sea');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.desk-panel', { state: 'hidden' });
    await page.waitForTimeout(400); // the foot and the address follow the caret a moment later
    await foot(page, 'The Flat Sea');
    if (!page.url().endsWith('/01')) throw new Error('A click in the contents was taken back: ' + page.url());
  });

  // 5. Ask in the Studio margin
  await runner.check('Studio: ask in the margin shows stubbed agent answer on the left', async () => {
    await page.route('**/api/summon', route => route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      body: makeSse([
        { event: 'delta', data: { text: 'The opening sentence establishes stillness before movement.' } },
        {
          event: 'done',
          data: {
            summon: {
              id: 's-studio-1',
              date: '2026-12-21',
              surface: 'studio',
              agent: 'claude',
              anchor: { ref: 'ms-the-sounding-ledger/01', quote: 'winter sea lay flat' },
              prompt: 'How does the opening read?',
              response: ['The opening sentence establishes stillness before movement.'],
              residue: { gloss: 'Opening establishes stillness before movement.' },
            },
          },
        },
      ]),
    }));

    try {
      await page.locator('.cm-content').click();
      await page.keyboard.press('Alt+a');
      await page.waitForSelector('.margin.left .dl-line', { timeout: 5000 });
      await page.waitForSelector('.dl-who button[data-agent="claude"]', { timeout: 5000 });
      const askInput = page.locator('.dl-line');
      await askInput.fill('@claude How does the opening read?');
      await askInput.press('Enter');

      await page.waitForFunction(
        () => document.querySelector('.margin.left .summon.answer .ans-body')?.innerText.includes('establishes stillness'),
        undefined,
        { timeout: 6000 }
      );
      await page.keyboard.press('Escape');
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 6. Reload keeps exact text and chapter title
  await runner.check('Studio: reload keeps the words, the names and the place', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector(UI_SELECTORS.editor, { timeout: 20000 });
    await foot(page, 'The Flat Sea');
    const shown = await text(page);
    // The line at the caret may show its Markdown signs.
    for (const part of ['The Flat Sea', ...VERBATIM_TEXT.split('\n').filter(Boolean)]) {
      if (!shown.includes(part) && !shown.includes(part.replace(/\*/g, ''))) throw new Error('Missing after a reload: ' + part);
    }
    if (!files().includes(VERBATIM_TEXT)) throw new Error('The file changed by being opened: ' + JSON.stringify(files()));
  });

  await runner.check('Studio: words typed just before leaving by keyboard are on disk', async () => {
    const last = 'Typed at the very last moment.';
    await page.locator(UI_SELECTORS.editor).focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' ' + last);
    await page.keyboard.press('Alt+1');
    await page.waitForSelector('.page.library', { timeout: 6000 });
    await waitForCondition(() => files().some(f => f.includes(last)), 'The last words typed never reached the disk', 6000);
  });

  await runner.check('Studio: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
