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
  pressShortcut,
  waitForCondition,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

const VERBATIM_TEXT = [
  'The winter sea lay flat under grey cloud — "not a ripple", he wrote.',
  '',
  'Second paragraph with *italic* words, numbers 1894–1902, and trailing cadence.',
].join('\n');

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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
    await page.waitForSelector(UI_SELECTORS.emptyState, { timeout: 6000 });
    await page.getByRole('button', { name: /Start a manuscript/i }).click();
    const titleInput = page.getByRole('textbox', { name: /Manuscript title/i });
    await titleInput.fill('The Sounding Ledger');
    await page.getByRole('button', { name: /^Create$/i }).click();
    await page.waitForSelector(UI_SELECTORS.editor, { timeout: 6000 });
    if (!page.url().includes('#studio/')) throw new Error('Expected #studio/ hash after creating manuscript');
  });

  // 2. Write, live word count, autosave to disk, and verbatim storage
  await runner.check('Studio: write updates word count, autosaves to disk verbatim', async () => {
    const ed = page.locator(UI_SELECTORS.editor);
    await ed.fill(VERBATIM_TEXT);

    await page.waitForFunction(
      () => {
        const wc = document.querySelector('.wc')?.textContent || '';
        return /\b2[45]\s+words\b/i.test(wc);
      },
      undefined,
      { timeout: 4000 }
    );

    // Wait for autosave indicator ("Saved")
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        return el && /Saved/i.test(el.textContent || '');
      },
      UI_SELECTORS.saveMark,
      { timeout: 6000 }
    );

    // Check file on disk preserves exact text
    const msRoot = path.join(srv.archiveDir, 'manuscripts');
    const mdContent = await waitForCondition(() => {
      if (!fs.existsSync(msRoot)) return null;
      const dirs = fs.readdirSync(msRoot);
      for (const d of dirs) {
        const p = path.join(msRoot, d);
        if (!fs.statSync(p).isDirectory()) continue;
        const mds = fs.readdirSync(p).filter(f => f.endsWith('.md'));
        if (mds.length) {
          const raw = fs.readFileSync(path.join(p, mds[0]), 'utf8');
          if (raw.includes('winter sea lay flat')) return raw;
        }
      }
      return null;
    }, 'Manuscript chapter .md file was not written to disk');

    if (mdContent !== VERBATIM_TEXT) {
      throw new Error(`Disk text differed from typed text.\nExpected: ${JSON.stringify(VERBATIM_TEXT)}\nActual:   ${JSON.stringify(mdContent)}`);
    }
  });

  // 3. Rename chapter
  await runner.check('Studio: rename chapter updates chapter list and persists', async () => {
    const chTitle = page.locator(UI_SELECTORS.chapterTitle);
    await chTitle.fill('The Flat Sea');
    await chTitle.blur();
    await page.waitForFunction(
      () => {
        const active = document.querySelector('.chapters .chl.on');
        return active && active.textContent.includes('The Flat Sea');
      },
      undefined,
      { timeout: 6000 }
    );
  });

  // 4. New chapter & switch chapters
  await runner.check('Studio: new chapter and switch chapters by click and [ ] keys', async () => {
    await page.getByRole('button', { name: /\+ New chapter/i }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('.chapters .chl').length === 2,
      undefined,
      { timeout: 6000 }
    );
    const ed = page.locator(UI_SELECTORS.editor);
    await ed.fill('Chapter two opens at low water.');
    await ed.blur();
    await page.waitForFunction(
      (sel) => /Saved/i.test(document.querySelector(sel)?.textContent || ''),
      UI_SELECTORS.saveMark,
      { timeout: 6000 }
    );

    // Switch back to Chapter 1 by clicking its link
    await page.locator('.chapters .chl', { hasText: 'The Flat Sea' }).click();
    await page.waitForFunction(
      (sel) => (document.querySelector(sel)?.value || '').includes('winter sea lay flat'),
      UI_SELECTORS.editor,
      { timeout: 6000 }
    );

    // Blur editor and switch with ] and [
    await page.locator(UI_SELECTORS.editor).blur();
    await pressShortcut(page, ']', { waitGuard: true });
    await page.waitForFunction(
      (sel) => (document.querySelector(sel)?.value || '').includes('Chapter two opens at low water'),
      UI_SELECTORS.editor,
      { timeout: 6000 }
    );
    await page.locator(UI_SELECTORS.editor).blur();
    await pressShortcut(page, '[', { waitGuard: true });
    await page.waitForFunction(
      (sel) => (document.querySelector(sel)?.value || '').includes('winter sea lay flat'),
      UI_SELECTORS.editor,
      { timeout: 6000 }
    );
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
      await page.locator('#ask').click();
      await page.waitForSelector('.margin.left .summon.composer .ask-input', { timeout: 5000 });
      await page.waitForSelector('.summon.composer .ask-agents button[data-agent="claude"]:not([disabled])', { timeout: 5000 });
      const askInput = page.locator('.summon.composer .ask-input');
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
  await runner.check('Studio: reload keeps exact typed text and renamed chapter', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector(UI_SELECTORS.editor, { timeout: 6000 });
    const val = await page.locator(UI_SELECTORS.editor).inputValue();
    if (val !== VERBATIM_TEXT) {
      throw new Error(`Reloaded text differed.\nExpected: ${JSON.stringify(VERBATIM_TEXT)}\nActual:   ${JSON.stringify(val)}`);
    }
    const titleVal = await page.locator(UI_SELECTORS.chapterTitle).inputValue();
    if (titleVal !== 'The Flat Sea') throw new Error(`Expected chapter title "The Flat Sea", got "${titleVal}"`);
  });

  await runner.check('Studio: words typed just before leaving by keyboard are on disk', async () => {
    const last = 'Typed at the very last moment.';
    await page.locator(UI_SELECTORS.editor).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' ' + last);
    await page.keyboard.press('Alt+1');
    await page.waitForSelector('.page.library', { timeout: 6000 });
    const root = path.join(srv.archiveDir, 'manuscripts');
    await waitForCondition(() => fs.readdirSync(root, { recursive: true })
      .some(f => /\.md$/.test(f) && fs.readFileSync(path.join(root, f), 'utf8').includes(last)), 'The last words typed never reached the disk', 6000);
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
