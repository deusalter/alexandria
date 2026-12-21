#!/usr/bin/env node
// Behaviour walk: Ask (@) and Arrange (hand, Step back, U hold, H panel) through the screen only.
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  UI_SELECTORS,
  MOCK_AGENTS,
  makeSse,
  importEpubApi,
  pressShortcut,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
});

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const ch1Id = imported.texts[0];
  const readerUrl = `${srv.baseUrl}/ui/index.html?theme=mordant&nohint#reader/${ch1Id}`;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await page.route('**/api/agents', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(MOCK_AGENTS),
  }));

  // 1. Ask: @ opens composer, choose agent, streamed answer in margin, Keep (K), persists after reload, Go to offers last answer
  await runner.check('Ask: @ opens, choose agent, streamed answer appears, Keep persists across reload, Go to offers last answer', async () => {
    const summonRecord = {
      id: 's-walk-01',
      date: '2026-12-21',
      surface: 'reader',
      agent: 'codex',
      anchor: { ref: `${ch1Id}:1`, quote: 'mark cut into stone' },
      prompt: 'What is the stone mark for?',
      response: ['The stone mark establishes a fixed tidal datum above salt reach.'],
      residue: {
        gloss: 'The stone mark establishes a fixed tidal datum above salt reach.',
        crossrefs: [],
        memory: [],
      },
    };

    await page.route('**/api/summon', route => {
      // Persist to archive/summons/ just as the real server endpoint does, so reload persistence is verified end-to-end.
      const sDir = path.join(srv.archiveDir, 'summons');
      fs.mkdirSync(sDir, { recursive: true });
      fs.writeFileSync(path.join(sDir, `${summonRecord.id}.json`), JSON.stringify(summonRecord, null, 2));
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: makeSse([
          { event: 'delta', data: { text: 'The stone mark establishes ' } },
          { event: 'delta', data: { text: 'a fixed tidal datum above salt reach.' } },
          { event: 'done', data: { summon: summonRecord } },
        ]),
      });
    });

    try {
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      // Press @ to open Ask composer
      await pressShortcut(page, '@', { waitGuard: true });
      await page.waitForSelector('.margin.left .summon.composer .ask-input', { timeout: 5000 });
      await page.waitForSelector('.summon.composer .ask-agents button[data-agent="codex"]:not([disabled])', { timeout: 5000 });

      // Choose Codex by clicking its button
      await page.locator('.summon.composer .ask-agents button[data-agent="codex"]').click();
      const askInput = page.locator('.summon.composer .ask-input');
      await askInput.fill('@codex What is the stone mark for?');
      await askInput.press('Enter');

      // Streamed answer appears in left margin
      await page.waitForFunction(
        () => document.querySelector('.margin.left .summon.answer .ans-body')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );

      // Keep with K
      await pressShortcut(page, 'K', { waitGuard: true });
      await page.waitForFunction(
        () => document.querySelector('.margin.left .summon.answer') === null &&
              document.querySelector('.margin.left')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );

      // Reload and confirm kept answer still in margin
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
      await page.waitForFunction(
        () => document.querySelector('.margin.left')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );

      // Go to (G) offers Last answer and opens it
      await pressShortcut(page, 'g', { waitGuard: true });
      await page.waitForSelector('#goto:not([hidden]) .go-item', { timeout: 5000 });
      const gotoText = await page.locator('#goto').innerText();
      if (!/Last answer/i.test(gotoText)) {
        throw new Error('Expected Go to to offer Last answer, got: ' + gotoText.slice(0, 140));
      }
      await page.locator('#goto .go-item', { hasText: /Last answer/i }).first().click();
      await page.waitForFunction(
        () => document.querySelector('.summon.answer .ans-body')?.innerText.includes('fixed tidal datum'),
        undefined,
        { timeout: 6000 }
      );
      await page.keyboard.press('Escape');
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 2. Ask: Contest (C, with an objection) and Dismiss (X)
  await runner.check('Ask: contest with objection (C) and dismiss (X)', async () => {
    await page.route('**/api/summon', route => route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      body: makeSse([
        { event: 'delta', data: { text: 'The surveyors worked only in winter.' } },
        { event: 'done', data: { summon: { id: 's-walk-02', agent: 'claude', prompt: 'When did they work?', response: ['The surveyors worked only in winter.'] } } },
      ]),
    }));

    try {
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
      await page.waitForSelector('.summon.composer .ask-agents button[data-agent="claude"]:not([disabled])', { timeout: 5000 });
      const askInput = page.locator('.summon.composer .ask-input');
      await askInput.fill('@claude When did they work?');
      await askInput.press('Enter');
      await page.waitForFunction(
        () => document.querySelector('.summon.answer .ans-body')?.innerText.includes('only in winter'),
        undefined,
        { timeout: 6000 }
      );

      // Contest with C and enter an objection
      await pressShortcut(page, 'C', { waitGuard: true });
      const objInput = page.locator('.summon.answer .contest input');
      await objInput.waitFor({ state: 'visible', timeout: 4000 });
      await objInput.fill('No — the text says calm weather, not winter.');
      await objInput.press('Enter');
      await page.waitForFunction(
        () => document.querySelector('.summon.answer .contest')?.innerText.includes('calm weather, not winter'),
        undefined,
        { timeout: 4000 }
      );

      // Open another Ask and Dismiss with X
      const answersBefore = await page.locator('.summon.answer').count();
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
      const askInput2 = page.locator('.summon.composer .ask-input');
      await askInput2.fill('@claude What about fog?');
      await askInput2.press('Enter');
      await page.waitForFunction(
        (prev) => document.querySelectorAll('.summon.answer').length > prev &&
          document.querySelectorAll('.summon.answer')[document.querySelectorAll('.summon.answer').length - 1]?.querySelector('.vb') !== null,
        answersBefore,
        { timeout: 6000 }
      );
      await pressShortcut(page, 'X', { waitGuard: true });
      await page.waitForFunction(
        (expected) => document.querySelectorAll('.summon.answer').length === expected,
        answersBefore,
        { timeout: 4000 }
      );
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 3. Ask: error from agent is shown plainly
  await runner.check('Ask: error from the agent is shown plainly', async () => {
    await page.route('**/api/summon', route => route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      body: makeSse([
        { event: 'error', data: { message: 'Claude CLI exited with status 1.' } },
      ]),
    }));

    try {
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
      const askInput = page.locator('.summon.composer .ask-input');
      await askInput.fill('@claude Explain this line.');
      await askInput.press('Enter');

      await page.waitForFunction(
        (sel) => Array.from(document.querySelectorAll(sel)).some(el => /Claude CLI exited with status 1/i.test(el.textContent || '')),
        UI_SELECTORS.summonError,
        { timeout: 6000 }
      );
      await page.keyboard.press('Escape');
    } finally {
      await page.unroute('**/api/summon');
    }
  });

  // 4. Ask: cancel while running
  await runner.check('Ask: cancel while running aborts cleanly', async () => {
    let releaseRoute = null;
    await page.route('**/api/summon', async route => {
      await new Promise(resolve => {
        releaseRoute = resolve;
        setTimeout(resolve, 4000);
      });
      try { await route.abort('aborted'); } catch {}
    });

    try {
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
      const askInput = page.locator('.summon.composer .ask-input');
      await askInput.fill('@claude Explain the whole chapter.');
      await askInput.press('Enter');

      const cancelBtn = page.locator('.summon.answer').getByRole('button', { name: /Cancel/i });
      await cancelBtn.waitFor({ state: 'visible', timeout: 5000 });
      await cancelBtn.click();

      await page.waitForFunction(
        () => document.querySelector('.summon.answer .ans-cancel') === null,
        undefined,
        { timeout: 4000 }
      );
    } finally {
      if (releaseRoute) releaseRoute();
      await page.unroute('**/api/summon');
    }
  });

  // 5. Arrange: changes page, signed with agent's name, U held shows as it was, H lists it, Step back undoes it
  await runner.check('Arrange: applies changes, signed with agent name, U hold previews original, H lists it, Step back undoes', async () => {
    await page.route('**/api/arrange', route => route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      body: makeSse([
        { event: 'progress', data: { message: 'Tuning the page…' } },
        {
          event: 'done',
          data: {
            id: 'arr-walk-01',
            agent: 'claude',
            scope: 'shell',
            say: 'Loosened the leading and quieted the chrome for night reading.',
            do: [
              {
                agent: 'claude-code',
                verb: 'tokens.tune',
                target: { surface: 'reader' },
                params: { leading: 1.74 },
                reason: 'Easier line spacing.',
              },
              {
                agent: 'claude-code',
                verb: 'layout.arrange',
                target: { region: 'chrome' },
                params: { state: 'quiet' },
                reason: 'Quieter navigation.',
              },
            ],
            refused: [],
            ms: 80,
          },
        },
      ]),
    }));

    try {
      await page.goto(readerUrl, { waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });

      const beforeLeading = await page.evaluate(() => document.documentElement.style.getPropertyValue('--leading'));

      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
      await page.waitForSelector('.summon.composer .ask-agents button[data-agent="claude"]:not([disabled])', { timeout: 5000 });
      const askInput = page.locator('.summon.composer .ask-input');
      await askInput.fill('@claude set this page for reading late at night');
      await askInput.press('Enter');

      // Page changes & signed in #stamp with agent name
      await page.waitForFunction(
        () => document.body.classList.contains('chrome-quiet') &&
              document.documentElement.style.getPropertyValue('--leading').trim() === '1.74' &&
              !document.getElementById('stamp').hidden,
        undefined,
        { timeout: 6000 }
      );
      const stampText = await page.locator('#stamp').innerText();
      if (!/Claude Code/i.test(stampText)) {
        throw new Error(`Expected #stamp to sign with Claude Code, got "${stampText}"`);
      }

      // Hold U: shows page as it was while held, restores arrangement on release
      await page.waitForTimeout(740);
      await page.keyboard.down('u');
      await page.waitForFunction(
        () => document.body.classList.contains('holding') && !document.body.classList.contains('chrome-quiet'),
        undefined,
        { timeout: 4000 }
      );
      const heldStamp = await page.locator('#stamp').innerText();
      if (!/As it was/i.test(heldStamp)) throw new Error(`Expected #stamp to say "As it was" while holding U, got "${heldStamp}"`);
      await page.keyboard.up('u');
      await page.waitForFunction(
        () => !document.body.classList.contains('holding') && document.body.classList.contains('chrome-quiet'),
        undefined,
        { timeout: 4000 }
      );

      // Hand panel (H) lists the arrangement
      await pressShortcut(page, 'h', { waitGuard: true });
      await page.waitForSelector('#hand:not([hidden])', { timeout: 4000 });
      const handText = await page.locator('#hand').innerText();
      if (!/Claude Code/i.test(handText) || !/1\.74/.test(handText)) {
        throw new Error(`Expected hand panel to list arrangement, got: ${handText.slice(0, 200)}`);
      }
      await page.keyboard.press('Escape');
      await page.waitForSelector('#hand[hidden]', { state: 'attached', timeout: 4000 });

      // Step back undoes it
      await page.locator('#stamp').getByRole('button', { name: /Step back/i }).click();
      await page.waitForFunction(
        (origLeading) => document.getElementById('stamp').hidden &&
          !document.body.classList.contains('chrome-quiet') &&
          document.documentElement.style.getPropertyValue('--leading') === origLeading,
        beforeLeading,
        { timeout: 6000 }
      );
    } finally {
      await page.unroute('**/api/arrange');
    }
  });

  await runner.check('Ask & Arrange: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
